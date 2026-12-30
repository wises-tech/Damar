// Presence live call mode (owner 2026-12-25): one wake word starts a persistent call.
// After that every turn is a natural back-and-forth without another wake word, and a long
// silence makes Damar ask whether the call should continue. Pure state machine so Node tests can
// drive the timers and check that Control settings really change the behavior.
(function (root) {
  'use strict';
  const STATES = Object.freeze({ IDLE: 'idle', LISTENING: 'listening', THINKING: 'thinking', SPEAKING: 'speaking', CONFIRMING: 'confirming', ENDING: 'ending' });
  const DEFAULTS = Object.freeze({ callIdlePromptSec: 45, callIdleReplySec: 20, callIdleReminderSec: 15 });
  const LIMITS = Object.freeze({ callIdlePromptSec: [5, 600], callIdleReplySec: [5, 300], callIdleReminderSec: [5, 300] });
  const IDLE_PROMPT_TEXT = 'Apakah panggilan masih mau dilanjutkan?';
  const IDLE_REMINDER_TEXT = 'Panggilan akan ditutup sebentar lagi jika tidak ada jawaban.';
  const IDLE_FAREWELL_TEXT = 'Panggilan ditutup karena tidak ada jawaban.';

  function isIntInRange(v, lo, hi) {
    return Number.isSafeInteger(v) && v >= lo && v <= hi;
  }

  function normalizeConfig(input) {
    const out = { ...DEFAULTS };
    if (input && typeof input === 'object') {
      for (const key of Object.keys(DEFAULTS)) {
        const [lo, hi] = LIMITS[key];
        if (isIntInRange(input[key], lo, hi)) out[key] = input[key];
      }
    }
    return out;
  }

  function normalizeUtterance(text) {
    return String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  }

  function stripAddress(normalized) {
    return normalized.replace(/^(?:damar|halo damar|hai damar|hei damar)\s+/, '').trim();
  }

  const END_CALL_PHRASES = Object.freeze([
    'akhiri panggilan', 'tutup panggilan', 'hentikan panggilan', 'matikan panggilan',
    'selesai panggilan', 'akhiri percakapan', 'tutup percakapan', 'akhiri',
    'standby', 'tidur', 'cukup', 'selesai',
  ]);
  const compact = (s) => String(s ?? '').replace(/\s+/g, '');
  const END_CALL_PHRASES_COMPACT = Object.freeze(END_CALL_PHRASES.map(compact));
  // "tidak usah, lanjut" should end; "jangan tutup" should not.
  const KEEP_OPEN_RE = /\b(?:jangan (?:tutup|akhiri|hentikan)|belum selesai|masih lanjut|lanjut(?:kan)?|masih|tetap)\b/;
  const DECLINE_RE = /\b(?:tidak|tdk|nggak|enggak|gak|ga|gitu|no|stop|berhenti|batal|akhiri|tutup|selesai|cukup|tinggal)\b/;
  const ACCEPT_RE = /\b(?:ya|iya|yup|lanjut|lanjutkan|masih|tetap|boleh|mau|ok|oke|baik|setuju|jangan (?:tutup|akhiri|hentikan))\b/;
  // Whisper sometimes glues Indonesian words together ("Akhiripanggilan", "Yalanjutkan").
  // Compact fallbacks keep the same intent without requiring word boundaries.
  const KEEP_OPEN_COMPACT_RE = /jangan(?:tutup|akhiri|hentikan)|belumselesai|masihlanjut|lanjut(?:kan)?|masih|tetap/;
  const DECLINE_COMPACT_RE = /tidak|tdk|nggak|enggak|gak|batal|berhenti|akhiri|tutup|selesai|cukup/;
  const ACCEPT_COMPACT_RE = /jangan(?:tutup|akhiri|hentikan)|^ya|^iya|^yup|lanjut(?:kan)?|masih|tetap|boleh|mau|oke|ok|baik|setuju/;

  function isEndCallCommand(text) {
    const normalized = normalizeUtterance(text);
    if (!normalized) return false;
    const stripped = stripAddress(normalized);
    return END_CALL_PHRASES.includes(stripped) || END_CALL_PHRASES_COMPACT.includes(compact(stripped));
  }

  // Reply classifier used while Damar waits after the idle prompt.
  // Returns 'continue' | 'end' | 'other'.
  function classifyIdleReply(text) {
    const normalized = normalizeUtterance(text);
    if (!normalized) return 'other';
    const stripped = stripAddress(normalized);
    const joined = compact(stripped);
    if (END_CALL_PHRASES.includes(stripped) || END_CALL_PHRASES_COMPACT.includes(joined)) return 'end';
    if (KEEP_OPEN_RE.test(stripped) || KEEP_OPEN_COMPACT_RE.test(joined)) return 'continue';
    if (DECLINE_RE.test(stripped) || DECLINE_COMPACT_RE.test(joined)) return 'end';
    if (ACCEPT_RE.test(stripped) || ACCEPT_COMPACT_RE.test(joined)) return 'continue';
    return 'other';
  }

  function createCallMode(options = {}) {
    const now = typeof options.now === 'function' ? options.now : () => Date.now();
    const setTimer = typeof options.setTimer === 'function'
      ? options.setTimer
      : (fn, ms) => {
        const t = setTimeout(fn, ms);
        if (t && typeof t.unref === 'function') t.unref();
        return t;
      };
    const clearTimer = typeof options.clearTimer === 'function' ? options.clearTimer : (t) => clearTimeout(t);
    const isBusy = typeof options.isBusy === 'function' ? options.isBusy : () => false;
    const BUSY_RETRY_MS = 250;

    let config = normalizeConfig(options.config);
    let state = STATES.IDLE;
    let active = false;
    let phase = 'none';
    let phaseStartedAt = null;
    let startedAt = null;
    let lastActivityAt = null;
    let timers = [];
    let transitions = [];

    function snapshot() {
      return {
        active,
        state,
        phase,
        config: { ...config },
        startedAt,
        lastActivityAt,
        transitions: transitions.slice(),
      };
    }

    function emit(reason) {
      const snap = snapshot();
      try { options.onState?.(snap, reason || null); } catch {}
      return snap;
    }

    function clearTimers() {
      const pending = timers;
      timers = [];
      for (const t of pending) { try { clearTimer(t); } catch {} }
    }

    function schedule(fn, ms) {
      let handle = null;
      handle = setTimer(() => {
        timers = timers.filter(x => x !== handle);
        fn();
      }, ms);
      timers.push(handle);
      return handle;
    }

    function scheduleWhenIdle(fn) {
      schedule(() => {
        if (!active) return;
        if (isBusy()) { scheduleWhenIdle(fn); return; }
        fn();
      }, BUSY_RETRY_MS);
    }

    function setState(next, reason) {
      state = next;
      transitions.push({ state: next, reason: reason || null, at: now() });
      return emit(reason);
    }

    function scheduleIdlePrompt() {
      clearTimers();
      const elapsed = lastActivityAt == null ? 0 : Math.max(0, now() - lastActivityAt);
      const remaining = Math.max(0, config.callIdlePromptSec * 1000 - elapsed);
      schedule(() => {
        if (!active) return;
        if (isBusy()) { scheduleWhenIdle(beginIdleConfirmation); return; }
        beginIdleConfirmation();
      }, remaining);
    }

    function scheduleReplyTimer() {
      clearTimers();
      if (!active) return;
      const elapsed = phaseStartedAt == null ? 0 : Math.max(0, now() - phaseStartedAt);
      const remaining = Math.max(0, config.callIdleReplySec * 1000 - elapsed);
      schedule(() => {
        if (!active) return;
        if (isBusy()) { scheduleWhenIdle(beginIdleReminder); return; }
        beginIdleReminder();
      }, remaining);
    }

    function scheduleIdleEnd() {
      schedule(() => {
        if (!active) return;
        if (isBusy()) { scheduleWhenIdle(() => { if (active) requestEnd('idle-timeout'); }); return; }
        requestEnd('idle-timeout');
      }, config.callIdleReminderSec * 1000);
    }

    function beginIdleConfirmation() {
      if (!active) return;
      clearTimers();
      phase = 'awaiting-reply';
      phaseStartedAt = now();
      setState(STATES.CONFIRMING, 'idle-prompt');
      let ret;
      try { ret = options.onAskIdlePrompt?.(IDLE_PROMPT_TEXT); } catch {}
      if (ret && typeof ret.then === 'function') {
        Promise.resolve(ret).then(() => { if (active && phase === 'awaiting-reply') { phaseStartedAt = now(); scheduleReplyTimer(); } },
          () => { if (active && phase === 'awaiting-reply') { phaseStartedAt = now(); scheduleReplyTimer(); } });
      } else {
        scheduleReplyTimer();
      }
    }

    function beginIdleReminder() {
      if (!active) return;
      clearTimers();
      phase = 'awaiting-reminder';
      phaseStartedAt = now();
      try { options.onIdleReminder?.(IDLE_REMINDER_TEXT); } catch {}
      scheduleIdleEnd();
    }

    function enterListening(reason) {
      clearTimers();
      const retry = reason === 'capture-open' && (phase === 'verifying' || phase === 'idle-wait');
      phase = 'idle-wait';
      if (!retry) lastActivityAt = now();
      if (state === STATES.LISTENING) {
        scheduleIdlePrompt();
        return emit(reason);
      }
      const snap = setState(STATES.LISTENING, reason);
      scheduleIdlePrompt();
      return snap;
    }

    function start({ reason = 'wake-word' } = {}) {
      active = true;
      startedAt = now();
      lastActivityAt = startedAt;
      transitions = [];
      return enterListening(reason);
    }

    function noteActivity(reason = 'activity') {
      if (!active) return snapshot();
      lastActivityAt = now();
      if (state === STATES.LISTENING) scheduleIdlePrompt();
      else if (state === STATES.CONFIRMING) {
        phaseStartedAt = now();
        if (phase === 'awaiting-reminder') { clearTimers(); scheduleIdleEnd(); }
        else { phase = 'awaiting-reply'; scheduleReplyTimer(); }
      }
      return emit(reason);
    }

    function markListening(reason = 'listening') {
      if (!active) return snapshot();
      return enterListening(reason);
    }

    function markTurnStart(pendingSpeaker = false) {
      if (!active) return snapshot();
      clearTimers();
      phase = pendingSpeaker ? 'verifying' : 'thinking';
      if (!pendingSpeaker) lastActivityAt = now();
      if (state === STATES.THINKING) return emit('turn-start');
      return setState(STATES.THINKING, 'turn-start');
    }

    function markSpeaking() {
      if (!active) return snapshot();
      clearTimers();
      phase = 'speaking';
      lastActivityAt = now();
      if (state === STATES.SPEAKING) return emit('tts-start');
      return setState(STATES.SPEAKING, 'tts-start');
    }

    function markSpeakingDone() {
      if (!active) return snapshot();
      if (state === STATES.CONFIRMING || state === STATES.ENDING) return snapshot();
      return enterListening('tts-done');
    }

    function handleTranscript(text) {
      if (!active) return { action: 'none', snapshot: snapshot() };
      const t = String(text ?? '').trim();
      if (!t) return { action: 'none', snapshot: snapshot() };
      if (isEndCallCommand(t)) {
        requestEnd('voice-command');
        return { action: 'end', snapshot: snapshot() };
      }
      if (state === STATES.CONFIRMING) {
        const reply = classifyIdleReply(t);
        if (reply === 'end') {
          requestEnd('user-declined');
          return { action: 'end', snapshot: snapshot() };
        }
        if (reply === 'continue') {
          phase = 'idle-wait';
          phaseStartedAt = null;
          lastActivityAt = now();
          setState(STATES.LISTENING, 'idle-reply-continue');
          scheduleIdlePrompt();
          return { action: 'continue', snapshot: snapshot() };
        }
        // Something else was said during the prompt: treat it as a new call turn.
        clearTimers();
        lastActivityAt = now();
        return { action: 'other', snapshot: snapshot() };
      }
      return { action: 'other', snapshot: snapshot() };
    }

    function requestEnd(reason = 'stopped') {
      if (phase === 'ending') return { snapshot: snapshot() };
      clearTimers();
      phase = 'ending';
      setState(STATES.ENDING, reason);
      active = false;
      let outcome;
      try { outcome = options.onEnd?.(reason, snapshot()); } catch {}
      phase = 'none';
      state = STATES.IDLE;
      transitions.push({ state: STATES.IDLE, reason: 'ended', at: now() });
      emit('ended');
      return { reason, outcome, snapshot: snapshot() };
    }

    function cancel(reason = 'cancelled') {
      if (!active && state === STATES.IDLE) return snapshot();
      clearTimers();
      active = false;
      phase = 'none';
      return setState(STATES.IDLE, reason);
    }

    function configure(next) {
      const prev = { ...config };
      if (next && typeof next === 'object') {
        for (const key of Object.keys(DEFAULTS)) {
          const [lo, hi] = LIMITS[key];
          if (isIntInRange(next[key], lo, hi)) config[key] = next[key];
        }
      }
      const changed = Object.keys(DEFAULTS).some(key => config[key] !== prev[key]);
      if (active && changed) {
        if (phase === 'idle-wait') scheduleIdlePrompt();
        else if (phase === 'awaiting-reply') scheduleReplyTimer();
        else if (phase === 'awaiting-reminder') {
          clearTimers();
          scheduleIdleEnd();
        }
      }
      return { ...config };
    }

    return {
      start,
      noteActivity,
      markListening,
      markTurnStart,
      markSpeaking,
      markSpeakingDone,
      handleTranscript,
      requestEnd,
      cancel,
      configure,
      isActive: () => active,
      getState: () => state,
      getConfig: () => ({ ...config }),
      snapshot,
    };
  }

  const api = {
    STATES,
    DEFAULTS,
    LIMITS,
    IDLE_PROMPT_TEXT,
    IDLE_REMINDER_TEXT,
    IDLE_FAREWELL_TEXT,
    END_CALL_PHRASES,
    normalizeConfig,
    isEndCallCommand,
    classifyIdleReply,
    createCallMode,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (root) root.DamarCallMode = api;
})(typeof window !== 'undefined' ? window : globalThis);

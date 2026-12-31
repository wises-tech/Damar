'use strict';
// CLI side of the Core Pandawa run + provider/model contract. Core owns lifecycle, receipts, provider state and
// authority; the CLI holds a durable dispatch record (uncertain POST -> reconcile by readback, never replay) and
// reports successful provider/model selections for the private profile (`persist`).
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const STATES = new Set(['ACCEPTED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED', 'OUTCOME_UNKNOWN']);
const DEFINITIVE = new Set([400, 401, 403, 404, 409, 413, 415, 424, 429]);
const safe = (v, n) => typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f-\x9f‪-‮⁦-⁩]/g, ' ').slice(0, n) : null;
const code = v => typeof v === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(v) ? v : null;
const stage = v => typeof v === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(v) ? v : null;
// Beginner-facing next steps for Core refusals. Text only; never changes behaviour.
// Client pre-check mirroring Core's model grant: '*' authorizes every model, otherwise the granted id.
// No list from Core means no pre-check; Core still decides.
const modelAuthorized = (row, model) => { const list = row && Array.isArray(row.authorizedModels) ? row.authorizedModels : null;
  if (!list || !model) return true;
  return list.some(m => m === '*' || m === model); };
const HINTS = Object.freeze({
  LIVE_INFERENCE_NOT_AUTHORIZED: 'This connection has no model grant yet. Grant it in DAMAR Control > Providers > Grant (legacy private sessions: provider allow <provider-id>).',
  LIVE_MODEL_NOT_AUTHORIZED: 'No model grant covers this model. Grant it in DAMAR Control > Providers > Grant (legacy private sessions: provider allow <provider-id>).',
  PROVIDER_NOT_CONNECTED: 'Connect a provider first: connect <name-or-preset> [base-url] [--key-env VARIABLE], e.g. connect openai --key-env OPENAI_API_KEY or connect ollama',
  NO_PROVIDER_CONNECTED: 'No provider is connected yet. Connect one: connect (shows presets), e.g. connect openai --key-env OPENAI_API_KEY or connect ollama',
  PROVIDER_URL_REQUIRED: 'A new connection needs its base URL: connect <name> https://<host>/v1 [--key-env VARIABLE]',
  CONNECTION_ID_INVALID: 'Connection names use lowercase letters, digits and dashes (max 32), e.g. my-router',
  PROVIDER_UNREACHABLE: 'The provider endpoint did not answer. Check the URL and that the service is running, then retry connect.',
  PROVIDER_METADATA_TIMEOUT: 'The provider took longer than 8 s to list models. Retry, or pick another provider with: connect',
  PROVIDER_AUTH_REQUIRED: 'The provider needs an API key: set it in an environment variable, then connect <provider-id> --key-env <VARIABLE>',
  MODEL_NOT_OFFERED_BY_PROVIDER: 'That model is not offered by the provider. See the valid list with: model list',
  PROVIDER_URL_NOT_ALLOWED: 'Use https:// for remote providers; plain http:// only for this computer (127.0.0.1, localhost, [::1]); no user:password in the URL.',
  UNKNOWN_PROVIDER: 'See your connections and the presets with: connect',
  INVALID_API_KEY_FORMAT: 'The API key must be one token without spaces (max 512 characters).',
  QUEUE_FULL: 'Core is busy (8 queued runs). Wait for runs to finish: subagent list',
  REQUEST_ID_CONFLICT: 'This request id was already used with different content; nothing was replayed.',
  OWNER_REQUIRED: 'This action needs Owner approval.',
  PROVIDER_ALLOW_UNAVAILABLE_ON_LIVE_CORE: 'Live Core has no provider model-grant POST route for the CLI. Manage grants in DAMAR Control > Providers > Grant. Nothing was changed.',
  PROVIDER_RENAME_UNAVAILABLE_ON_LIVE_CORE: 'Live Core has no provider rename route. Nothing was changed.',
  PROVIDER_REVOKE_UNAVAILABLE_ON_LIVE_CORE: 'Live Core revoke would delete the whole provider record; use DAMAR Control > Providers instead. Nothing was changed.',
  DELEGATE_SYNC_NOT_CANCELLABLE: 'A synchronous delegate run finishes inside the request and is not recorded in the Core runs list; there is nothing to cancel.',
  DISCUSSION_NOT_RUNNING: 'Core reports no council debate is running. Nothing was cancelled.',
});
function rejected(namespace, r, extra = {}) {
  const error = code(r.body?.error);
  return { state: 'REJECTED', namespace, httpStatus: r.status, error, ...(HINTS[error] ? { hint: HINTS[error] } : {}), ...extra };
}
function runView(r) {
  if (!r || !/^run_[a-f0-9]{32}$/.test(r.runId) || !STATES.has(r.state)) throw Error('UNRECOGNIZED_SUBAGENT_READBACK');
  return { runId: r.runId, requestId: safe(r.requestId, 64), worker: safe(r.worker, 16), state: r.state, cancelRequested: r.cancelRequested === true,
    reason: safe(r.reason, 48), provider: safe(r.provider, 32), model: safe(r.model, 48), outputPreview: safe(r.outputPreview, 240), error: safe(r.error, 120), attempts: Number.isSafeInteger(r.attempts) ? r.attempts : null };
}
const holdDir = client => path.join(client.sessionDirectory, 'cli-subagent-intents');
// Live Rust Core clients have a dataDirectory and no private sessionDirectory. Legacy mocks (no
// dataDirectory) and explicit private sessions keep the /api/r6 + hold-file behaviour unchanged.
const isLiveCore = client => Boolean(client && client.dataDirectory && !client.sessionDirectory);
const LIVE_RUN_ID = /^(?:council|delegate)-[0-9]{10,}$/;
function liveRunView(r) {
  if (!r || typeof r.runId !== 'string' || !LIVE_RUN_ID.test(r.runId)) throw Error('UNRECOGNIZED_SUBAGENT_READBACK');
  if (!STATES.has(r.state)) throw Error('UNRECOGNIZED_SUBAGENT_READBACK');
  const members = Array.isArray(r.memberModels) ? r.memberModels.slice(0, 32).map(m => ({ member: safe(m?.member, 16), name: safe(m?.name, 32), model: safe(m?.model, 128), provider: safe(m?.provider, 32) })) : [];
  return { runId: r.runId, worker: safe(r.worker, 16), state: r.state, cancelRequested: r.cancelRequested === true,
    provider: safe(r.provider, 32), model: safe(r.model, 128), outputPreview: safe(r.outputPreview, 240), attempts: Number.isSafeInteger(r.attempts) ? r.attempts : null,
    ...(members.length ? { members } : {}), trigger: safe(r.trigger?.kind, 24), autonomous: r.autonomous === true,
    ...(Number.isSafeInteger(r.createdAt) ? { createdAt: r.createdAt } : {}), ...(Number.isSafeInteger(r.updatedAt) ? { updatedAt: r.updatedAt } : {}) };
}
function liveRefusal(body, fallback = 'CORE_REQUEST_REJECTED') {
  const error = code(body?.error) || fallback;
  return { state: 'REJECTED', namespace: 'provider', httpStatus: 200, error, ...(HINTS[error] ? { hint: HINTS[error] } : {}) };
}
async function liveList(client, signal) {
  // Live Core returns the global newest-20 council runs (not session-scoped, no sync delegates).
  const r = await client.r9('/api/r9/pandawa/runs', { signal });
  if (!r.ok || r.body?.success !== true || !Array.isArray(r.body.data?.runs)) throw Error('UNRECOGNIZED_SUBAGENT_READBACK');
  return r.body.data.runs.map(liveRunView);
}
function retryWait(ms, signal) {
  if (signal?.aborted) return Promise.reject(Error('SUBAGENT_RECONCILE_CANCELLED'));
  return new Promise((resolve, reject) => {
    const done = fn => { clearTimeout(timer); signal?.removeEventListener?.('abort', abort); fn(); };
    const abort = () => done(() => reject(Error('SUBAGENT_RECONCILE_CANCELLED')));
    const timer = setTimeout(() => done(resolve), ms);
    signal?.addEventListener?.('abort', abort, { once: true });
    if (signal?.aborted) abort();
  });
}
async function list(client, signal) {
  // Only this CLI session's runs (cross-session isolation); Core filters by the session key.
  const r = await client.r9('/api/r9/pandawa/runs?cliSession=' + client.sessionId, { signal });
  if (!r.ok || r.body?.success !== true || !Array.isArray(r.body.data?.runs)) throw Error('UNRECOGNIZED_SUBAGENT_READBACK');
  return r.body.data.runs.map(runView);
}
async function providers(client, signal) {
  const r = await client.r9('/api/r9/provider', { signal });
  const d = r.body?.data;
  if (!r.ok || !Array.isArray(d?.providers) || !(typeof d.liveInferenceAuthorized === 'boolean' || typeof d.liveInference === 'boolean')) throw Error('UNRECOGNIZED_PROVIDER_READBACK');
  const rows = d.providers.map(p => ({ id: safe(p.id, 32), label: safe(p.label, 80), grantStatus: safe(p.grantStatus, 24), kind: safe(p.kind, 16), configurationVersion: safe(p.configurationVersion, 100), authorizedModels: Array.isArray(p.authorizedModels) ? p.authorizedModels.filter(m => typeof m === 'string') : null, baseUrl: typeof p.baseUrl === 'string' ? p.baseUrl : null, configured: p.configured === true, executable: p.executable === true, reason: code(p.reason), hasKey: p.hasKey === true, keyRemembered: p.keyRemembered === true, model: safe(p.model, 128) }));
  // Live Core reports `active` as the provider label (e.g. "9router-local") while rows carry the catalog id
  // ("9router"). Match either so a second synthetic row is not invented; only add one when truly unknown.
  if (d.active && !rows.some(p => p.id === d.active || p.label === d.active)) rows.unshift({ id: safe(d.active, 32), label: safe(d.active, 80), grantStatus: 'granted', kind: 'live', configurationVersion: null, authorizedModels: ['*'], baseUrl: null, configured: true, executable: d.executable === true, reason: null, hasKey: true, keyRemembered: true, model: safe(d.model, 128) });
  return { active: safe(d.active, 32), model: safe(d.model, 128), executable: d.executable === true, liveInference: (d.liveInferenceAuthorized ?? d.liveInference) === true,
    presets: (Array.isArray(d.presets) ? d.presets : []).map(p => ({ id: safe(p.id, 32), label: safe(p.label, 80), baseUrl: typeof p.baseUrl === 'string' ? p.baseUrl : '', keyRequired: p.keyRequired === true })),
    onboarding: code(d.onboarding), providers: rows,
    unavailable: (d.unavailable || []).map(p => ({ id: safe(p.id, 32), reason: code(p.reason) })) };
}
async function models(client, id, signal) {
  const r = await client.r9('/api/r9/models?provider=' + id, { signal });
  if (!r.ok) return { error: rejected('model', r) };
  const raw = r.body?.data?.models || (Array.isArray(r.body?.data?.entries) ? r.body.data.entries.map(e => e?.model || e?.id) : null);
  if (!Array.isArray(raw)) throw Error('UNRECOGNIZED_MODEL_READBACK');
  return { models: [...new Set(raw.map(m => safe(m, 128)).filter(Boolean))] };
}
const providerLabel = p => `${p.id}  ${p.kind === 'live' ? (p.label || '') + '  ' : ''}${p.kind !== 'live' ? 'ready (offline, zero cost)' : p.grantStatus === 'granted' ? 'granted: ' + (p.authorizedModels || []).join(', ') : p.grantStatus === 'needs-new-grant' ? 'needs a new grant (URL changed or expired): DAMAR Control > Providers > Grant (legacy: provider allow ' + p.id + ')' : 'needs a grant: DAMAR Control > Providers > Grant (legacy: provider allow ' + p.id + ')'}`;
const presetLabel = p => `+ ${p.id}  add ${p.label}${p.baseUrl ? '  ' + p.baseUrl : ''}${p.keyRequired ? '  (needs --key-env)' : ''}`;
async function select(client, provider, model, signal, expectedVersion) {
  const r = await client.r9('/api/r9/provider', { method: 'POST', role: 'owner', body: { provider, ...(model ? { model } : {}), ...(expectedVersion ? { expectedVersion } : {}) }, signal });
  if (!r.ok) return rejected('provider', r);
  const d = r.body.data || {};
  if (typeof d.error === 'string' && d.error) return liveRefusal(d);
  if (d.ok === false) return liveRefusal({ ...d, error: d.error || 'PROVIDER_SELECTION_REJECTED' });
  return { state: 'SELECTED', namespace: 'provider', provider: safe(d.active || provider, 32), model: safe(d.model || model, 128), executable: d.executable !== false,
    ...(d.executable ? {} : { notice: HINTS.LIVE_INFERENCE_NOT_AUTHORIZED }), persist: { provider: safe(d.active, 32), model: safe(d.model, 128) }, next: 'model pick  (choose another model)' };
}
async function dispatch(client, p, { signal, confirmOwner, env = process.env }) {
  if (p.action === 'provider' && p.op === 'status') {
    const s = await providers(client, signal);
    return { state: 'READ_ONLY', namespace: 'provider', ...s };
  }
  if (p.action === 'connect' && p.op === 'pick') {
    const s = await providers(client, signal);
    // Existing connections first, then presets not added yet (a preset only prefills the URL; nothing connects by itself).
    const presets = s.presets.filter(p => p.id !== 'custom' && !s.providers.some(x => x.id === p.id));
    return { state: 'PICK', namespace: 'provider', pick: { kind: 'provider', title: s.providers.length ? 'Connect a provider' : 'Connect a provider (none connected yet)', choices: [...s.providers.map(providerLabel), ...presets.map(presetLabel)], ids: [...s.providers.map(x => x.id), ...presets.map(x => x.id)], index: Math.max(0, s.providers.findIndex(x => x.id === s.active)) },
      providers: s.providers, presets: s.presets, help: 'Up/Down + Enter to connect, Esc to cancel. Presets needing a key: connect <preset> --key-env VARIABLE. Any other endpoint: connect <name> <base-url> [--key-env VARIABLE]. A live connection runs once a grant covers the model: DAMAR Control > Providers > Grant on live Core (legacy private session: provider allow <id>).' };
  }
  if (p.action === 'model' && (p.op === 'pick' || p.op === 'list')) {
    const s = await providers(client, signal), id = p.provider || s.active;
    const m = await models(client, id, signal);
    if (m.error) return m.error;
    const current = id === s.active ? s.model : s.providers.find(x => x.id === id)?.model;
    if (p.op === 'list') return { state: 'READ_ONLY', namespace: 'model', provider: id, models: m.models, current, metadataOnly: true };
    return { state: 'PICK', namespace: 'model', pick: { kind: 'model', title: 'Choose a model for ' + id, provider: id, choices: m.models.slice(0, 32), index: Math.max(0, m.models.indexOf(current)) }, provider: id, total: m.models.length, help: 'Up/Down + Enter to select, Esc to cancel (nothing changes).' };
  }
  if (p.action === 'model' && p.op === 'use') {
    const s = await providers(client, signal);
    if (!await confirmOwner({ action: 'model use', planId: s.active + '/' + p.model, version: 1 })) throw Error('OWNER_CONFIRMATION_CANCELLED');
    return select(client, s.active, p.model, signal);
  }
  if (p.action === 'provider' && ['allow', 'rename', 'remove'].includes(p.op)) {
    const live = isLiveCore(client);
    if (live && ['allow', 'rename'].includes(p.op)) {
      const error = p.op === 'allow' ? 'PROVIDER_ALLOW_UNAVAILABLE_ON_LIVE_CORE' : 'PROVIDER_RENAME_UNAVAILABLE_ON_LIVE_CORE';
      return { state: 'REJECTED', namespace: 'provider', provider: p.provider, error, hint: HINTS[error] };
    }
    const s = await providers(client, signal), row = s.providers.find(x => x.id === p.provider);
    if (!row || row.kind !== 'live') return { state: 'REJECTED', namespace: 'provider', error: 'UNKNOWN_PROVIDER', hint: HINTS.UNKNOWN_PROVIDER };
    const plan = { allow: `allow every model of ${p.provider} (${row.baseUrl}) for ${p.days} days`, rename: `rename ${p.provider} to "${p.label}"`, remove: `remove ${p.provider} and its remembered key` }[p.op];
    if (!await confirmOwner({ action: 'provider ' + p.op, planId: plan, version: 1 })) throw Error('OWNER_CONFIRMATION_CANCELLED');
    const call = { allow: ['/api/r9/provider/model-grant', { approval: 'cli-owner-' + Date.now(), provider: p.provider, baseUrl: row.baseUrl, model: '*', expiresAt: Date.now() + p.days * 86400000, expectedVersion: row.configurationVersion }],
      rename: ['/api/r9/connect', { provider: p.provider, label: p.label, expectedVersion: row.configurationVersion }],
      remove: live ? ['/api/r9/provider/remove', { id: p.provider, provider: p.provider }] : ['/api/r9/provider/remove', { provider: p.provider, expectedVersion: row.configurationVersion }] }[p.op];
    const r = await client.r9(call[0], { method: 'POST', role: 'owner', body: call[1], signal });
    if (!r.ok) return rejected('provider', r);
    if (live && p.op === 'remove') {
      const d = r.body?.data || {};
      if (typeof d.error === 'string' && d.error) return liveRefusal(d);
      if (d.deleted === 0) return { state: 'REJECTED', namespace: 'provider', provider: p.provider, error: 'PROVIDER_NOT_FOUND_IN_REGISTRY', hint: 'Core reported 0 deleted rows; nothing was removed.' };
      return { state: 'REMOVED', namespace: 'provider', provider: p.provider, deleted: Number.isSafeInteger(d.deleted) ? d.deleted : null, authority: 'Core provider registry' };
    }
    return { state: { allow: 'ALLOWED', rename: 'RENAMED', remove: 'REMOVED' }[p.op], namespace: 'provider', provider: p.provider, ...(p.op === 'allow' ? { model: '*', days: p.days, next: 'model pick ' + p.provider } : {}) };
  }
  if (p.action === 'provider' && p.op === 'use') {
    if (isLiveCore(client)) {
      const s = await providers(client, signal);
      if (!s.providers.some(x => x.id === p.provider || x.label === p.provider)) return { state: 'REJECTED', namespace: 'provider', provider: p.provider, error: 'UNKNOWN_PROVIDER', hint: HINTS.UNKNOWN_PROVIDER };
    }
    if (!await confirmOwner({ action: 'provider use', planId: p.provider + (p.model ? '/' + p.model : ''), version: 1 })) throw Error('OWNER_CONFIRMATION_CANCELLED');
    return select(client, p.provider, p.model, signal);
  }
  if (p.action === 'connect' && p.op === 'connect') {
    let apiKey;
    if (p.keyEnv) { apiKey = env[p.keyEnv]; if (typeof apiKey !== 'string' || !apiKey) return { state: 'REJECTED', namespace: 'connect', error: 'KEY_ENV_EMPTY', hint: `Environment variable ${p.keyEnv} is not set in this CLI process.` }; }
    let baseUrl = p.baseUrl, label;
    if (!p.provider.startsWith('offline-fixture-') && !baseUrl) {
      // A new connection named after a preset takes the preset's URL and label (prefill only).
      const s = await providers(client, signal), preset = s.presets.find(x => x.id === p.provider && x.baseUrl);
      if (!s.providers.some(x => x.id === p.provider)) {
        if (!preset) return { state: 'REJECTED', namespace: 'connect', error: 'PROVIDER_URL_REQUIRED', hint: HINTS.PROVIDER_URL_REQUIRED };
        baseUrl = preset.baseUrl; label = preset.label;
        if (preset.keyRequired && !apiKey) return { state: 'REJECTED', namespace: 'connect', error: 'PROVIDER_AUTH_REQUIRED', hint: `${preset.label} needs an API key: connect ${p.provider} --key-env <VARIABLE>` };
      }
    }
    if (!await confirmOwner({ action: 'connect provider', planId: p.provider, version: 1 })) throw Error('OWNER_CONFIRMATION_CANCELLED');
    if (!p.provider.startsWith('offline-fixture-')) {
      const body = { provider: p.provider, ...(baseUrl ? { baseUrl } : {}), ...(label ? { label } : {}), ...(apiKey ? { apiKey } : {}) };
      const r = await client.r9('/api/r9/connect', { method: 'POST', role: 'owner', body, signal });
      if (!r.ok) return rejected('connect', r);
      const d = r.body?.data || {};
      if (d.ok === false) {
        const error = code(d.error) || 'PROVIDER_CONNECT_FAILED';
        return { state: 'REJECTED', namespace: 'connect', provider: p.provider, error, ...(stage(d.stage) ? { stage: stage(d.stage) } : {}), ...(HINTS[error] ? { hint: HINTS[error] } : {}) };
      }
      // A live connection has no model until the Owner picks one (never the first listed).
      const keyStored = apiKey ? 'Core memory only (re-enter after Core restart); never displayed' : 'none';
      return { state: 'CONNECTED', namespace: 'connect', provider: p.provider, models: d.models ?? null, keyStored,
        next: (d.grantStatus === 'granted' || isLiveCore(client) ? '' : 'provider allow ' + p.provider + '  then  ') + 'model pick ' + p.provider };
    }
    const s = await select(client, p.provider, undefined, signal);
    return s.state === 'SELECTED' ? { ...s, namespace: 'connect', keyStored: apiKey ? 'Core memory only (re-enter after Core restart); never displayed' : 'none' } : s;
  }
  if (p.action === 'subagent' && isLiveCore(client)) {
    if (p.op === 'list') {
      const runs = await liveList(client, signal);
      return { state: 'READ_ONLY', namespace: 'subagent', runs, scope: 'global newest-20 council runs from Core', sessionScoped: false, includesSyncDelegates: false, authority: 'Core Pandawa lifecycle readback' };
    }
    if (p.op === 'reconcile') {
      if (p.requestId.startsWith('delegate-')) return { state: 'NOT_TRACKED', namespace: 'subagent', requestId: p.requestId, replay: 'never automatic', note: 'Synchronous delegate runs are not recorded in the Core runs list.' };
      const run = (await liveList(client, signal)).find(item => item.runId === p.requestId) || null;
      return run ? { state: 'RECONCILED', namespace: 'subagent', run } : { state: 'NOT_FOUND', namespace: 'subagent', requestId: p.requestId, replay: 'never automatic' };
    }
    if (p.op === 'cancel') {
      if (p.runId.startsWith('delegate-')) return { state: 'REJECTED', namespace: 'subagent', runId: p.runId, error: 'DELEGATE_SYNC_NOT_CANCELLABLE', hint: HINTS.DELEGATE_SYNC_NOT_CANCELLABLE };
      if (!await confirmOwner({ action: 'subagent cancel', planId: p.runId, version: 1 })) throw Error('OWNER_CONFIRMATION_CANCELLED');
      let r;
      try { r = await client.r9(`/api/r9/pandawa/discussions/${p.runId}/cancel`, { method: 'POST', role: 'owner', body: { role: 'owner' }, signal }); }
      catch { return { state: 'OUTCOME_UNKNOWN', namespace: 'subagent', runId: p.runId, replay: 'never automatic', note: 'Core did not confirm the cancel request; nothing was replayed.' }; }
      if (!r.ok) {
        const error = code(r.body?.error);
        if (DEFINITIVE.has(r.status) || error === 'DISCUSSION_NOT_RUNNING') return rejected('subagent', r, { runId: p.runId, globalCouncilFlag: true });
        return { state: 'OUTCOME_UNKNOWN', namespace: 'subagent', runId: p.runId, httpStatus: r.status, replay: 'never automatic' };
      }
      const d = r.body?.data || {};
      if (d.cancelRequested === true) return { state: 'CANCEL_REQUESTED', namespace: 'subagent', runId: p.runId, cancelRequested: true, scope: 'global council cancel flag (Core does not match the requested discussion id)', authority: 'Core Pandawa cancel readback' };
      return rejected('subagent', { status: 200, body: { error: d.error || 'CANCEL_NOT_CONFIRMED' } }, { runId: p.runId });
    }
    // run: live Core runs a synchronous delegate turn for a named Pandawa member, or an
    // asynchronous council debate when worker is council. No hold file is ever written on live.
    if (!await confirmOwner({ action: 'subagent run', planId: p.worker, version: 1 })) throw Error('OWNER_CONFIRMATION_CANCELLED');
    let r;
    try { r = await client.r9('/api/r9/pandawa/discussions', { method: 'POST', role: 'owner', body: { mode: 'delegate', worker: p.worker, task: p.task, role: 'owner' }, signal }); }
    catch { return { state: 'OUTCOME_UNKNOWN', namespace: 'subagent', worker: p.worker, replay: 'never automatic', note: 'Core did not confirm the delegate request; nothing was replayed.' }; }
    if (!r.ok) {
      const err = code(r.body?.error);
      if (DEFINITIVE.has(r.status) || ['PROVIDER_NOT_CONFIGURED', 'TASK_REQUIRED', 'PANDAWA_NOT_FOUND', 'COUNCIL_ALREADY_RUNNING'].includes(err)) return rejected('subagent', r, { replay: 'never automatic' });
      return { state: 'OUTCOME_UNKNOWN', namespace: 'subagent', httpStatus: r.status, replay: 'never automatic', note: 'Core did not confirm the delegate request; nothing was replayed.' };
    }
    const d = r.body?.data || {};
    if (typeof d.error === 'string' && d.error) return rejected('subagent', { status: 200, body: { error: d.error } }, { replay: 'never automatic' });
    if (d.ok === false) return rejected('subagent', { status: 200, body: { error: d.error || 'SUBAGENT_RUN_REJECTED' } }, { replay: 'never automatic' });
    const id = typeof d.discussionId === 'string' && d.discussionId ? d.discussionId : d.id;
    if (typeof id !== 'string' || !LIVE_RUN_ID.test(id)) throw Error('UNRECOGNIZED_SUBAGENT_READBACK');
    if (id.startsWith('delegate-')) {
      return { state: 'COMPLETED', namespace: 'subagent', sync: true, cancellable: false,
        run: { runId: id, worker: safe(d.worker, 16), state: 'COMPLETED', provider: safe(d.provider, 32), model: safe(d.model, 128), outputPreview: safe(d.answer, 240), answer: safe(d.answer, 240), ...(Number.isSafeInteger(d.at) ? { updatedAt: d.at } : {}) },
        note: 'Synchronous Pandawa delegate call completed inside the POST response; it is not recorded in the Core runs list and cannot be cancelled.' };
    }
    return { state: 'ACCEPTED', namespace: 'subagent', scope: 'global council run', sessionScoped: false,
      run: { runId: id, worker: safe(d.worker, 16) || 'pandawa', state: STATES.has(d.state) ? d.state : 'RUNNING', outputPreview: safe(d.topic, 240), cancelRequested: d.cancelRequested === true },
      note: 'Council run started asynchronously; Core cancel uses one global flag.' };
  }
  if (p.op === 'list') return { state: 'READ_ONLY', namespace: 'subagent', runs: await list(client, signal), authority: 'Core Pandawa lifecycle readback' };
  if (p.op === 'reconcile') {
    const file = path.join(holdDir(client), p.requestId + '.json');
    let run = null;
    const deadline = Date.now() + 1500;
    do {
      run = (await list(client, signal)).find(r => r.requestId === p.requestId) || null;
      if (run || !fs.existsSync(file) || Date.now() >= deadline) break;
      await retryWait(Math.min(100, deadline - Date.now()), signal);
    } while (true);
    if (!run) return { state: fs.existsSync(file) ? 'NOT_FOUND_HELD' : 'NO_HOLD', namespace: 'subagent', requestId: p.requestId, replay: 'never automatic' };
    fs.rmSync(file, { force: true });
    return { state: 'RECONCILED', namespace: 'subagent', run };
  }
  if (p.op === 'cancel') {
    if (!await confirmOwner({ action: 'subagent cancel', planId: p.runId, version: 1 })) throw Error('OWNER_CONFIRMATION_CANCELLED');
    const r = await client.r9(`/api/r9/pandawa/runs/${p.runId}/cancel`, { method: 'POST', role: 'owner', body: {}, signal });
    if (!r.ok) return rejected('subagent', r, { run: r.body?.data ? runView(r.body.data) : null });
    return { state: 'CANCEL_REQUESTED', namespace: 'subagent', run: runView(r.body.data), interruptible: r.body.data.interruptible === true };
  }
  // run
  if (!await confirmOwner({ action: 'subagent run', planId: p.worker, version: 1 })) throw Error('OWNER_CONFIRMATION_CANCELLED');
  const requestId = 'req_' + crypto.randomUUID().replace(/-/g, '');
  fs.mkdirSync(holdDir(client), { recursive: true });
  const file = path.join(holdDir(client), requestId + '.json');
  const fd = fs.openSync(file, 'wx');
  try { fs.writeFileSync(fd, JSON.stringify({ schema: 1, requestId, worker: p.worker, digest: crypto.createHash('sha256').update(p.task).digest('hex'), createdAt: Date.now() })); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  let r;
  try { r = await client.r9('/api/r9/pandawa/runs', { method: 'POST', role: 'owner', body: { requestId, cliSession: client.sessionId, worker: p.worker, task: p.task }, signal }); }
  catch { return { state: 'OUTCOME_UNKNOWN_HELD', namespace: 'subagent', requestId, next: 'subagent reconcile ' + requestId }; }
  if (r.ok) { fs.rmSync(file, { force: true }); return { state: r.body.duplicate ? 'DUPLICATE' : 'ACCEPTED', namespace: 'subagent', run: runView(r.body.data) }; }
  if (DEFINITIVE.has(r.status)) fs.rmSync(file, { force: true });
  return DEFINITIVE.has(r.status) ? rejected('subagent', r, { requestId }) : { state: 'OUTCOME_UNKNOWN_HELD', namespace: 'subagent', httpStatus: r.status, requestId };
}
function pendingHolds(client) {
  const d = holdDir(client);
  return fs.existsSync(d) ? fs.readdirSync(d).filter(n => /^req_[a-f0-9]{32}\.json$/.test(n)).map(n => n.slice(0, -5)) : [];
}
// Live Core settings Apply: one Owner confirmation, POST /api/r9/connect, optional /api/r9/provider
// activation, then a GET readback. No expectedVersion, no revoke, no legacy receipt file.
async function applyProviderLive(client, { provider, model, baseUrl, apiKey }, { confirmOwner, signal }, row) {
  if (row && row.kind === 'live' && !modelAuthorized(row, model)) return { state: 'REJECTED', namespace: 'provider', provider, error: 'LIVE_MODEL_NOT_AUTHORIZED', hint: HINTS.LIVE_MODEL_NOT_AUTHORIZED };
  if (row && row.baseUrl && require('./provider-endpoint.cjs').sameEndpoint(provider, baseUrl, row.baseUrl)) baseUrl = undefined;
  const binding = { action: 'settings apply provider', planId: provider + (model ? '/' + model : ''), version: 1 };
  if (!await confirmOwner(binding)) throw Error('OWNER_CONFIRMATION_CANCELLED');
  // Only connect when there is a new endpoint/key, or the provider is not known yet. Selecting a
  // model on an already connected provider goes straight to POST /api/r9/provider (no endpoint probe).
  let d = {};
  if (baseUrl !== undefined || apiKey !== undefined || !row) {
    // Rust connect_provider requires the baseUrl for every non-preset connection, even when only a
    // new key is stored. Re-send the unchanged endpoint in that case.
    const endpointForConnect = baseUrl !== undefined ? baseUrl : apiKey !== undefined && row?.baseUrl ? row.baseUrl : undefined;
    const body = { provider, ...(endpointForConnect !== undefined ? { baseUrl: endpointForConnect } : {}), ...(model ? { model } : {}), ...(apiKey !== undefined ? { apiKey } : {}) };
    const r = await client.r9('/api/r9/connect', { method: 'POST', role: 'owner', body, signal });
    if (!r.ok) return rejected('connect', r);
    d = r.body?.data || {};
    if (d.ok === false) {
      const error = code(d.error) || 'PROVIDER_CONNECT_FAILED';
      return { state: 'REJECTED', namespace: 'connect', provider, error, ...(stage(d.stage) ? { stage: stage(d.stage) } : {}), ...(HINTS[error] ? { hint: HINTS[error] } : {}) };
    }
  }
  let selected = null;
  if (model) {
    selected = await select(client, provider, model, signal);
    if (selected.state !== 'SELECTED') return { ...selected, configurationSaved: baseUrl !== undefined || apiKey !== undefined };
  }
  let readback = null;
  try { readback = await providers(client, signal); } catch {}
  if (model && readback && readback.model !== model) return { state: 'OUTCOME_UNKNOWN', namespace: 'provider', provider, model, error: 'PROVIDER_APPLY_NOT_CONFIRMED_BY_READBACK', configurationSaved: true };
  if (!model) return { state: 'CONNECTED', namespace: 'provider', provider, model: null, executable: false, models: d.models ?? null, verified: readback ? { active: readback.active, model: readback.model, executable: readback.executable } : null };
  return { ...selected, namespace: 'provider', provider: selected.provider || provider, model: selected.model || model, executable: readback ? readback.executable : selected.executable,
    verified: readback ? { active: readback.active, model: readback.model, executable: readback.executable } : null };
}
// Settings Control Center: one Owner confirmation, then (live providers) connect with the typed loopback URL / key in
// the Core POST body (never a command argument, log or transcript line), then select provider + model in Core.
async function applyProvider(client, { provider, model, baseUrl, apiKey, remember }, { confirmOwner, signal } = {}) {
  const { receipt, reconcile } = require('./provider-apply-receipt.cjs');
  const pending = await reconcile(client);
  if (pending) {
    receipt(client, {provider:pending.provider, model:pending.model, phase:'RECONCILED'});
    return { state: 'REJECTED', error: 'PROVIDER_APPLY_RECONCILED_REVIEW_STATE', reconciliation: pending };
  }
  const s = await providers(client, signal), row = s.providers.find(p => p.id === provider);
  if (isLiveCore(client)) return applyProviderLive(client, { provider, model, baseUrl, apiKey, remember }, { confirmOwner, signal }, row);
  if (!row) return { state: 'REJECTED', namespace: 'provider', error: 'UNKNOWN_PROVIDER' };
  if (require('./provider-endpoint.cjs').sameEndpoint(provider, baseUrl, row.baseUrl)) baseUrl = undefined;
   if (row.kind === 'live' && !modelAuthorized(row, model)) return { state: 'REJECTED', namespace: 'provider', error: 'LIVE_MODEL_NOT_AUTHORIZED' };
  if (!await confirmOwner({ action: 'settings apply provider', planId: provider + (model ? '/' + model : ''), version: 1 })) throw Error('OWNER_CONFIRMATION_CANCELLED');
  let connected = false, version = row.configurationVersion;
  receipt(client, { provider, model, phase: 'PREPARED' });
  try {
   if (row.kind === 'live' && (baseUrl !== undefined || apiKey !== undefined || remember !== undefined)) {
      const r = await client.r9('/api/r9/connect', { method: 'POST', role: 'owner', body: { provider, ...(version ? {expectedVersion:version} : {}), ...(baseUrl !== undefined ? { baseUrl } : {}), ...(model ? { model } : {}), ...(apiKey !== undefined ? { apiKey, remember: true } : {}), ...(apiKey === undefined && typeof remember === 'boolean' ? { remember } : {}) }, signal });
     if (!r.ok) { receipt(client, {provider, model, phase: DEFINITIVE.has(r.status) ? 'REJECTED' : 'UNKNOWN'}); return DEFINITIVE.has(r.status) ? rejected('connect', r) : {state:'OUTCOME_UNKNOWN',error:'PROVIDER_APPLY_OUTCOME_UNKNOWN'}; }
     connected = true; version = r.body?.data?.configurationVersion;
     receipt(client, {provider, model, phase: model ? 'CONNECTED' : 'COMPLETE'});
    // A credential-only Apply establishes connection and metadata, but does not select a model.
    // The Owner must choose one explicitly in a later Apply before live dispatch becomes executable.
    if (!model) return { state: 'CONNECTED', provider, model: null, executable: false, models: r.body?.data?.models ?? null };
  }
   receipt(client, {provider, model, phase: 'SELECTING'});
   const selected = await select(client, provider, model, signal, version);
   receipt(client, {provider, model, phase: selected.state === 'SELECTED' ? 'COMPLETE' : connected ? 'PARTIAL' : 'UNKNOWN'});
   if (selected.state !== 'SELECTED' && row.kind === 'live' && (apiKey !== undefined || baseUrl !== undefined)) return { ...selected, configurationSaved: true };
   return selected;
  } catch {
    receipt(client, {provider, model, phase: connected ? 'PARTIAL' : 'UNKNOWN'});
    let reconciliation = null; try { reconciliation = await reconcile(client); } catch {}
    return {state:'OUTCOME_UNKNOWN', error:'PROVIDER_APPLY_OUTCOME_UNKNOWN', configurationSaved:connected, reconciliation};
  }
}
async function revokeProvider(client, provider, { confirmOwner, signal } = {}) {
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(provider || '') || provider.startsWith('offline-fixture-')) throw Error('UNKNOWN_PROVIDER');
  // On live Core, /api/r9/provider/revoke deletes the whole provider record; never dispatch it from CLI.
  if (isLiveCore(client)) throw Error('PROVIDER_REVOKE_UNAVAILABLE_ON_LIVE_CORE');
  if (!await confirmOwner({ action: 'revoke provider credential', planId: provider, version: 1 })) throw Error('OWNER_CONFIRMATION_CANCELLED');
  const r = await client.r9('/api/r9/provider/revoke', { method: 'POST', role: 'owner', body: { provider }, signal });
  if (!r.ok) throw Error(r.body?.error || 'PROVIDER_REVOCATION_FAILED');
  return r.body.data;
}
module.exports = { modelAuthorized, dispatch, runView, pendingHolds, HINTS, select, providers, models, applyProvider, revokeProvider };

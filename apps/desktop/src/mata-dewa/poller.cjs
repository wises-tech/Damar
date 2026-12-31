'use strict';
// Scheduled Mata Dewa poller: the ONLY allowed egress path for Mata Dewa feed data.
//
// Council decision prop-council-1797911284542 (ACC owner):
//  - The chat process has no egress and no credentials; this non-chat poller fills the
//    verified cache that the chat process reads (apps/desktop/src/mata-dewa/cache-only.cjs).
//  - Allowed hosts stay fixed in the feed table (feeds.cjs) and egress.cjs; area and
//    length are bounded; feeds keep their own minimum refresh interval (minRefreshSec).
//  - A last fetch failure is stored as a failure, not as data.
//
// Usage: node poller.cjs <dataDir> [--dry-run]
// Run periodically by damar-core (spawn_mata_poller_scheduler) or manually.
const fs = require('node:fs');
const path = require('node:path');
const { sanitizeSettings } = require('./feeds.cjs');
const q = require('./query.cjs');

const POLL_KINDS = ['cuaca', 'petir', 'gempa', 'banjir', 'kebakaran', 'satelit', 'udara', 'lalu-lintas'];
const MAX_AREAS = 5;
const POLL_LIMIT = 10;
const CACHE_FILE_NAME = 'mata-dewa-agent-cache.json';

function resolvePython() {
  const explicit = process.env.DAMAR_PYTHON;
  if (explicit && path.isAbsolute(explicit) && fs.existsSync(explicit)) return explicit;
  const local = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'DAMAR', 'python');
  if (local && fs.existsSync(local)) return local;
  try {
    const bundled = path.join(__dirname, '..', '..', '.release-tools', 'python.3.12.10', 'python.exe');
    if (fs.existsSync(bundled)) return bundled;
  } catch (_) {}
  return 'python';
}

function resolveKeyDir(dir) {
  if (process.platform === 'win32') return path.join(dir, 'provider-keys');
  const local = path.join(dir, 'provider-keys');
  const localAppData = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'DAMAR', 'provider-keys');
  if (localAppData && fs.existsSync(localAppData)) return localAppData;
  return local;
}

function readSettings(dataDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDir, 'core-settings.json'), 'utf8').replace(/^\uFEFF/, ''));
  } catch (_) { return {}; }
}

function areasFrom(cfg) {
  const areas = [];
  for (const a of Array.isArray(cfg.areas) ? cfg.areas : []) {
    const lat = Number(a && a.lat), lon = Number(a && a.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    areas.push({
      id: String(a.id || ('area-' + areas.length)), name: String(a.name || 'Area'),
      lat, lon, radiusKm: Math.max(5, Math.min(460, Number(a.radiusKm) || 150)),
    });
  }
  return areas.slice(0, MAX_AREAS);
}

async function pollOnce(dataDir, { kinds = POLL_KINDS, now = Date.now } = {}) {
  const doc = readSettings(dataDir);
  const cfg = sanitizeSettings(doc.mataDewa);
  if (!cfg.consent) return { ok: false, error: 'MATA_DEWA_CONSENT_REQUIRED', egress: 'none', results: [] };
  const areas = areasFrom(cfg);
  if (!areas.length) return { ok: false, error: 'MATA_DEWA_PLACE_REQUIRED', egress: 'none', results: [] };
  const keyStore = require('../core-host/key-store.cjs').createKeyStore({ dir: resolveKeyDir(dataDir), python: resolvePython() });
  const organ = require('./index.cjs').createMataDewa({
    settings: { mataDewa: () => ({ mataDewa: cfg }) },
    keyStore,
    cacheFile: path.join(dataDir, CACHE_FILE_NAME),
    timeoutMs: 7500,
    now,
  });
  const results = [];
  for (const area of areas) {
    for (const kind of kinds) {
      const out = { area: area.name, kind, ok: false };
      try {
        const answer = await organ.query({ kind, resolvedPlace: area, limit: POLL_LIMIT }, 'poller');
        out.ok = !!answer.ok;
        out.feed = answer.feed || null;
        out.source = answer.source || null;
        out.count = answer.count || 0;
        out.freshness = answer.freshness || null;
        out.error = answer.error || null;
      } catch (err) {
        out.error = String(err && err.message || err).slice(0, 160);
      }
      results.push(out);
    }
  }
  // Give the organ's persist timer a moment to flush the cache file before exit.
  await new Promise(resolve => setTimeout(resolve, 150));
  return { ok: results.some(r => r.ok), egress: 'poller-only', at: new Date(now()).toISOString(), results };
}

if (require.main === module) {
  const dataDir = process.argv[2] || process.cwd();
  const dryRun = process.argv.includes('--dry-run');
  if (dryRun) {
    const doc = readSettings(dataDir);
    const cfg = sanitizeSettings(doc.mataDewa);
    process.stdout.write(JSON.stringify({
      ok: true, dryRun: true, consent: !!cfg.consent,
      feeds: cfg.feeds, areas: areasFrom(cfg), kinds: POLL_KINDS,
      cacheFile: path.join(dataDir, CACHE_FILE_NAME),
    }, null, 2));
  } else {
    pollOnce(dataDir).then(r => {
      process.stdout.write(JSON.stringify(r));
      process.exit(0);
    }).catch(err => {
      process.stdout.write(JSON.stringify({ ok: false, error: 'MATA_DEWA_POLLER_FAILED', detail: String(err && err.message || err) }));
      process.exit(0);
    });
  }
}

module.exports = { pollOnce, POLL_KINDS, areasFrom, resolvePython, resolveKeyDir };

'use strict';
// Read-only adapter for Rust agent turns. Use the same policy, feeds and
// location resolver as the desktop organ. Never send the chat transcript.
const fs = require('node:fs');
const path = require('node:path');
const q = require('./mata-dewa/query.cjs');
function resolvePython() {
  const explicit = process.env.DAMAR_PYTHON;
  if (explicit && path.isAbsolute(explicit) && fs.existsSync(explicit)) return explicit;
  const dirs = String(process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean);
  for (const d of dirs) {
    if (/windowsapps/i.test(d)) continue;
    for (const name of ['python.exe', 'python3.exe', 'python']) {
      const candidate = path.join(d, name);
      try { if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate; } catch (_) {}
    }
  }
  return explicit || null;
}
function resolveKeyDir(dir) {
  if (process.env.DAMAR_KEY_STORE) return process.env.DAMAR_KEY_STORE;
  const local = path.join(dir, 'provider-keys');
  if (fs.existsSync(local)) return local;
  const roaming = process.env.APPDATA && path.join(process.env.APPDATA, 'Damar', 'provider-keys');
  if (roaming && fs.existsSync(roaming)) return roaming;
  const localAppData = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'DAMAR', 'provider-keys');
  if (localAppData && fs.existsSync(localAppData)) return localAppData;
  return local;
}
async function run(input, dir) {
  let settings = {};
  try { settings = JSON.parse(fs.readFileSync(path.join(dir, 'core-settings.json'), 'utf8')); } catch (_) {}
  const cfg = settings.mataDewa || {};
  if (cfg?.consent !== true) return {error:'MATA_DEWA_CONSENT_REQUIRED'};
  const normalized = q.normalizeKind(input.kind, '') || q.normalizeKind('', input.kind);
  if (!normalized) return {error:'MATA_DEWA_KIND_UNKNOWN'};
  const place = String(input.place || '').trim();
  let resolved = q.resolvePlace({place});
  const cacheFile = path.join(dir, 'mata-geocode-cache.json');
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch (_) {}
  const cacheKey = q.norm(place);
  if (place && cache[cacheKey]?.lat && cache[cacheKey]?.lon) resolved = cache[cacheKey];
  else if (place) {
    const online = await q.resolvePlaceOnline({place});
    if (online) {
      resolved = online;
      if (online.via && online.via.includes('OpenStreetMap')) {
        cache[cacheKey] = online;
        try { fs.writeFileSync(cacheFile, JSON.stringify(cache)); } catch (_) {}
      }
    }
  }
  if (place && !resolved) return {error:'MATA_DEWA_PLACE_UNKNOWN'};
  if (!resolved && !cfg.areas?.length) return {error:'MATA_DEWA_PLACE_REQUIRED'};
  const keyStore = require('./core-host/key-store.cjs').createKeyStore({
    dir: resolveKeyDir(dir), python: resolvePython()
  });
  const organ = require('./mata-dewa/index.cjs').createMataDewa({
    settings:{mataDewa:()=>({mataDewa:cfg})}, keyStore,
    cacheFile:path.join(dir,'mata-dewa-agent-cache.json'), timeoutMs:7500
  });
  const answer = await organ.query({kind:normalized,place,limit:normalized==='cctv'?12:5,resolvedPlace:resolved},'requester');
  return {...answer,locationSource:resolved?.via || 'area konfigurasi',locationSourceUrl:resolved?.sourceUrl || null};
}
if (require.main === module) {
  Promise.resolve().then(()=>run(JSON.parse(fs.readFileSync(0,'utf8')),process.argv[2]))
    .catch(()=>({error:'MATA_DEWA_QUERY_FAILED'}))
    .then(data=>process.stdout.write(JSON.stringify(data),()=>process.exit(0)));
}
module.exports={run, resolvePython, resolveKeyDir};

'use strict';
// Read-only adapter for Rust agent turns. Use the same policy, feeds and
// location resolver as the desktop organ. Never send the chat transcript.
const fs = require('node:fs');
const path = require('node:path');
const q = require('./mata-dewa/query.cjs');
async function run(input, dir) {
  let settings = {};
  try { settings = JSON.parse(fs.readFileSync(path.join(dir, 'core-settings.json'), 'utf8')); } catch (_) {}
  const cfg = settings.mataDewa || {};
  if (cfg?.consent !== true) return {error:'MATA_DEWA_CONSENT_REQUIRED'};
  const kind = input.kind === 'lalu-lintas' ? 'traffic' : input.kind;
  const normalized = q.normalizeKind(kind, '');
  if (!normalized) return {error:'MATA_DEWA_KIND_UNKNOWN'};
  const place = String(input.place || '').trim();
  const resolved = q.resolvePlace({place});
  if (place && !resolved) return {error:'MATA_DEWA_PLACE_UNKNOWN'};
  if (!resolved && !cfg.areas?.length) return {error:'MATA_DEWA_PLACE_REQUIRED'};
  const keyStore = require('./core-host/key-store.cjs').createKeyStore({
    dir:process.env.DAMAR_KEY_STORE || path.join(require('node:os').homedir(),'AppData','Local','DAMAR','provider-keys')
  });
  const organ = require('./mata-dewa/index.cjs').createMataDewa({
    settings:{mataDewa:()=>({mataDewa:cfg})}, keyStore,
    cacheFile:path.join(dir,'mata-dewa-agent-cache.json'), timeoutMs:7500
  });
  const answer = await organ.query({kind,place,limit:5},'requester');
  return {...answer,locationSource:resolved?.via || 'area konfigurasi'};
}
if (require.main === module) {
  Promise.resolve().then(()=>run(JSON.parse(fs.readFileSync(0,'utf8')),process.argv[2]))
    .catch(()=>({error:'MATA_DEWA_QUERY_FAILED'}))
    .then(data=>process.stdout.write(JSON.stringify(data),()=>process.exit(0)));
}
module.exports={run};

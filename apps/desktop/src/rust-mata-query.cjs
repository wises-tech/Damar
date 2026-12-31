'use strict';
// Read-only, cache-only adapter for Rust agent turns.
// Council decision prop-council-1797911284542 (ACC owner):
//  - A chat message mentioning "BMKG" is not a command to fetch data.
//  - The process that receives chat messages has NO egress and NO credentials, so this
//    module only reads the verified cache written by the scheduled poller
//    (apps/desktop/src/mata-dewa/poller.cjs) through mata-dewa/cache-only.cjs.
//  - It never imports egress.cjs / index.cjs / key-store.cjs, never calls fetch and never
//    opens http/https/net/dns.
const fs = require('node:fs');
const cacheOnly = require('./mata-dewa/cache-only.cjs');

async function run(input, dir) {
  return cacheOnly.queryFromCache(input || {}, { dataDir: dir || process.cwd() });
}

function main() {
  const dir = process.argv[2] || process.cwd();
  let raw = '';
  try { raw = fs.readFileSync(0, 'utf8'); } catch (_) { raw = ''; }
  let input = {};
  try { input = JSON.parse(raw || '{}'); } catch (_) { input = {}; }
  run(input, dir).then(out => {
    process.stdout.write(JSON.stringify(out));
  }).catch(err => {
    process.stdout.write(JSON.stringify({
      ok: false, cacheOnly: true, egress: 'none',
      error: 'MATA_DEWA_CACHE_ONLY_FAILED',
      note: String(err && err.message || err),
    }));
  });
}

if (require.main === module) main();

module.exports = { run };

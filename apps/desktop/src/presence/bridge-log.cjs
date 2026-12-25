'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');

// One rolling backup. Never persist request payloads, URL parameters or exception text.
function createBridgeLog(file, limit = 4 * 1024 * 1024) {
  const active = new Map();
  let queue = Promise.resolve(), queued = 0;
  function append(event) {
    if (queued >= 64) return;
    queued++;
    queue = queue.then(async () => {
      await fs.mkdir(path.dirname(file), {recursive:true});
      const size = await fs.stat(file).then(s => s.size, () => 0);
      if (size >= limit) await fs.rename(file, file + '.1');
      await fs.appendFile(file, JSON.stringify(event) + '\n', {mode:0o600});
    }).catch(() => {}).finally(() => { queued--; });
  }
  function failure({route, method, code, status}) {
    const key = String(route).split('?')[0].replace(/[a-f0-9-]{16,}/gi, ':id').slice(0,100);
    const now = Date.now(), old = active.get(key);
    if (old && old.code === code && now - old.start < 60000) { old.count++; return; }
    if (active.size >= 64 && !old) active.delete(active.keys().next().value);
    const row = {route:key, method, code:/^[A-Z0-9_]+$/.test(code) ? code : 'ERROR', status, start:now, count:1};
    active.set(key,row);
    append({...row,t:new Date(now).toISOString(),previousCount:old?.count});
  }
  function recovered(route) {
    for (const [key,row] of active) {
      if (route && key !== route) continue;
      active.delete(key);
      append({...row,t:new Date().toISOString(),durationMs:Date.now()-row.start,code:'RECOVERED'});
    }
    return queue;
  }
  return {failure,recovered};
}
module.exports = {createBridgeLog};

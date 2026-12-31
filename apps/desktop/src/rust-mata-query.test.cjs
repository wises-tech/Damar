const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const test = require('node:test');
const {run} = require('./rust-mata-query.cjs');
test('Mata Dewa checks consent, rejects unknown locations and resolves configured locations locally', async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'damar-mata-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const config=consent=>fs.writeFileSync(path.join(dir,'core-settings.json'),JSON.stringify({
    mataDewa:{consent,areas:[{id:'test',name:'Test',lat:-6,lon:110,radiusKm:150}],refreshSec:{}}
  }));
  config(false);
  assert.equal((await run({kind:'cuaca',place:'Bogor'},dir)).error,'MATA_DEWA_CONSENT_REQUIRED');
  config(true);
  assert.equal((await run({kind:'unknown'},dir)).error,'MATA_DEWA_KIND_UNKNOWN');
  assert.equal((await run({kind:'cuaca',place:'UnknownCity999'},dir)).error,'MATA_DEWA_PLACE_UNKNOWN');
  assert.equal((await run({kind:'tempat',place:'Semarang'},dir)).place.name,'Semarang');
  assert.equal((await run({kind:'tempat'},dir)).place.name,'Test');
});

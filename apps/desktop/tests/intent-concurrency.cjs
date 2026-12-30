'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { IntentStore } = require('../src/cli/intents.cjs');
if (process.argv[2] === '--child') {
  try {
    new IntentStore(process.argv[3]).begin({ sessionId: 'independent-' + process.pid, runtimeId: 'test-runtime', action: 'execute' });
    console.log('ACCEPTED');
  } catch (error) { console.log(error.message); }
} else {
  const directory = fs.mkdtempSync('D:/Damar/R9_WORK/r7r3-scratch/oneshot-20261113-212021/intent-race-');
  const launch = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [__filename, '--child', directory], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.on('error', reject); child.on('exit', code => resolve({ code, output: output.trim() }));
  });
  Promise.all([launch(), launch()]).then(results => {
    const pass = results.filter(r => r.output === 'ACCEPTED').length === 1 &&
      results.filter(r => r.output === 'MUTATION_HELD_RECONCILE_REQUIRED').length === 1 &&
      new IntentStore(directory).list().length === 1;
    const evidence = { version: 'cli-engineering-01', scope: 'CLI intent-store independent process exclusion only, not service execution', results, pass };
    fs.writeFileSync(require('./evidence-out.cjs')('intent-concurrency.json'), JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify(evidence)); process.exitCode = pass ? 0 : 1;
  }).catch(error => { console.error('INTENT_CONCURRENCY_FAILED', /^[A-Z0-9_]+$/.test(error.message) ? error.message : error.code || error.name); process.exitCode = 1; });
}

'use strict';
// Only use temporary profiles and unprivileged dynamic ports. The client waits
// for READY from its own child, so a port collision fails before any requests.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomInt } = require('node:crypto');

module.exports = function isolatedCore() {
  const port = randomInt(49152, 65536);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'damar-core-fixture-'));
  const env = { NODE_ENV: 'test', DAMAR_CORE_TEST_FIXTURES: '1',
    DAMAR_CORE_PORT: String(port), DAMAR_DATA_ROOT: scratch };
  for (const key of ['SystemRoot', 'WINDIR', 'ComSpec', 'PATH', 'PATHEXT', 'TEMP', 'TMP', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA']) env[key] = scratch;
  return { env, port, dir: path.join(scratch, 'session'), base: 'http://127.0.0.1:' + port };
};

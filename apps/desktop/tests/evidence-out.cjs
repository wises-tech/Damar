'use strict';
// Evidence output isolation: harnesses write only into an explicit run directory and never overwrite a file.
const fs = require('node:fs'), path = require('node:path');
module.exports = function evidenceOut(name) {
  const dir = process.env.DAMAR_EVIDENCE_DIR;
  if (!dir || !path.isAbsolute(dir)) throw Error('DAMAR_EVIDENCE_DIR_REQUIRED');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  if (fs.existsSync(file)) throw Error('EVIDENCE_EXISTS_REFUSED');
  return file;
};

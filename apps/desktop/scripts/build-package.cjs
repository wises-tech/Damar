'use strict';
// Builds the private, versioned, runnable pre-acceptance package (NOT REVIEW READY) plus an integrity manifest,
// then performs an independent readback. Usage: node scripts/build-package.cjs <generated-docs-dir>
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { hashTree } = require('../src/core-host/core-host.cjs');
const root = path.resolve(__dirname, '..');
const generatedDocs = process.argv[2];
const INCLUDE = ['damar.cmd', 'RUN_DAMAR_CLI.ps1', 'START_DAMAR_CORE.ps1', 'src', 'w5-cli', 'python-vendor', 'core-snapshot', 'inherited-v53', 'docs', 'tests', 'scripts'];
const EXCLUDE = /(^|[\\/])(__pycache__|\.claude|\.opencode|graphify-out|evidence)([\\/]|$)|\.pyc$/i;
const aggregate = files => crypto.createHash('sha256').update(files.map(f => `${f.path}|${f.bytes}|${f.sha256}`).join('\n')).digest('hex');
// Version identity derives from the exact runtime bytes.
const runtimeFiles = INCLUDE.flatMap(p => { const full = path.join(root, p); return fs.statSync(full).isDirectory() ? hashTree(full).map(f => ({ ...f, path: p + '/' + f.path })) : [{ path: p, bytes: fs.statSync(full).size, sha256: crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex') }]; }).filter(f => !EXCLUDE.test(f.path));
const sourceAggregate = aggregate(runtimeFiles);
const version = `0.9.2-preacceptance.20261115.${sourceAggregate.slice(0, 8)}`;
const dest = path.join(path.dirname(root), `damar-cli-${version}`);
if (fs.existsSync(dest)) throw Error('PACKAGE_EXISTS ' + dest);
fs.mkdirSync(dest);
for (const f of runtimeFiles) { const to = path.join(dest, f.path); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(root, f.path), to, fs.constants.COPYFILE_EXCL); }
for (const name of ['COMMAND_REFERENCE.md', 'MIGRATION_FROM_OLD_COMMANDS.md']) fs.copyFileSync(path.join(generatedDocs, name), path.join(dest, 'docs', name), fs.constants.COPYFILE_EXCL);
const snap = JSON.parse(fs.readFileSync(path.join(root, 'core-snapshot/SNAPSHOT_MANIFEST.json'), 'utf8'));
fs.writeFileSync(path.join(dest, 'VERSION.json'), JSON.stringify({ product: 'DAMAR CLI', version, builtUtc: new Date().toISOString(), status: 'NOT REVIEW READY', reviewReady: false,
  pendingGates: ['Owner physical terminal acceptance (docs/PHYSICAL_ACCEPTANCE_PROCEDURE.md)', 'Live provider inference test (docs/LIVE_INFERENCE_TEST_PLAN.md, not authorized)'],
  sourceAggregate, coreSnapshot: { srcAggregate: snap.src.aggregate, modulesAggregate: snap.modules.aggregate, packages: snap.modules.packages.length }, liveInference: false }, null, 2));
fs.writeFileSync(path.join(dest, 'NOT_REVIEW_READY.txt'), 'DAMAR CLI ' + version + '\r\nNOT REVIEW READY: Owner physical terminal acceptance and live-provider testing are pending.\r\nSee docs\\OWNER_REVIEW_GUIDE.md.\r\n');
const files = hashTree(dest);
fs.writeFileSync(path.join(dest, 'PACKAGE_MANIFEST.json'), JSON.stringify({ version, algorithm: 'SHA-256', count: files.length, bytes: files.reduce((n, f) => n + f.bytes, 0), aggregate: aggregate(files), files }, null, 1));
// Independent readback: re-enumerate and compare (missing / extra / mismatch), manifest excluded from itself.
const manifest = JSON.parse(fs.readFileSync(path.join(dest, 'PACKAGE_MANIFEST.json'), 'utf8'));
const now = hashTree(dest).filter(f => f.path !== 'PACKAGE_MANIFEST.json');
const want = new Map(manifest.files.map(f => [f.path, f])), have = new Map(now.map(f => [f.path, f]));
const missing = [...want.keys()].filter(p => !have.has(p)), extra = [...have.keys()].filter(p => !want.has(p)), mismatch = [...want.keys()].filter(p => have.has(p) && have.get(p).sha256 !== want.get(p).sha256);
// Secret / attribution scan over first-party files (vendored third-party trees reported separately).
const firstParty = now.filter(f => !/node_modules\/|python-vendor\/|inherited-v53\/node\.exe/.test(f.path) && f.bytes < 2e6);
const patterns = { privateKey: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, awsKey: /AKIA[0-9A-Z]{16}/, openaiKey: /\bsk-[A-Za-z0-9]{20,}/, githubToken: /\bgh[pousr]_[A-Za-z0-9]{30,}/, bearerLiteral: /Bearer [A-Za-z0-9]{32,}/ };
const hits = [];
for (const f of firstParty) { const text = fs.readFileSync(path.join(dest, f.path), 'utf8'); for (const [k, re] of Object.entries(patterns)) if (re.test(text)) hits.push({ file: f.path, pattern: k }); }
const forbiddenDirs = now.filter(f => /(^|\/)(\.claude|\.opencode|evidence|graphify-out)\//.test(f.path)).length;
const readback = { version, package: dest, files: manifest.count, bytes: manifest.bytes, aggregate: manifest.aggregate, manifestSha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(dest, 'PACKAGE_MANIFEST.json'))).digest('hex'),
  missing: missing.length, extra: extra.length, mismatch: mismatch.length, secretPatternHits: hits, forbiddenDirFiles: forbiddenDirs };
readback.pass = !missing.length && !extra.length && !mismatch.length && !hits.length && !forbiddenDirs;
console.log(JSON.stringify(readback, null, 1));
process.exitCode = readback.pass ? 0 : 1;

'use strict';
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..'); const source = path.join(root, 'src/ui-platform/browser'); const out = path.join(root, 'dist/uix-w4');
// Deterministic CommonJS packaging of the actual shared modules; no browser copy
// of their logic or registry. Only static relative JS/JSON dependencies are allowed.
const modules = new Map();
const idFor = (file) => path.relative(root, file).split(path.sep).join('/');
function collect(file) {
  const id = idFor(file); if (modules.has(id)) return id;
  if (path.extname(file) === '.json') { modules.set(id, `module.exports = ${JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8')))};`); return id; }
  modules.set(id, '');
  const code = fs.readFileSync(file, 'utf8').replace(/require\(['"]([^'"]+)['"]\)/g, (_match, spec) => {
    if (!spec.startsWith('.')) throw new Error(`non-relative browser dependency: ${spec}`);
    const base = path.resolve(path.dirname(file), spec);
    const dependency = [base, `${base}.js`, `${base}.json`].find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
    if (!dependency) throw new Error(`missing browser dependency: ${spec}`);
    return `require(${JSON.stringify(collect(dependency))})`;
  });
  modules.set(id, code); return id;
}
const entry = collect(path.join(source, 'runtime.js'));
const bundled = `(function(){'use strict';\nconst modules={\n${[...modules].sort(([a], [b]) => a.localeCompare(b)).map(([id, code]) => `${JSON.stringify(id)}:function(module,exports,require){\n${code}\n}`).join(',\n')}\n};\nconst cache={};function require(id){if(cache[id])return cache[id].exports;const module=cache[id]={exports:{}};modules[id](module,module.exports,require);return module.exports;}\nglobalThis.DamarUIRuntime=require(${JSON.stringify(entry)});\n})();\n`;
fs.mkdirSync(out, { recursive: true });
for (const file of ['index.html', 'styles.css', 'entry.js']) fs.copyFileSync(path.join(source, file), path.join(out, file));
fs.writeFileSync(path.join(out, 'runtime.js'), bundled);
console.log(`UI browser build ok: ${out}; shared modules=${modules.size}`);

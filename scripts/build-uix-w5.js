'use strict';
// W5 packaging uses the W4 static-relative-module build strategy. Every W4
// module is imported from its frozen source; no platform implementation copy.
const fs = require('node:fs'), path = require('node:path');
const root = path.join(__dirname, '..'), source = path.join(root, 'src/presence-ui/browser'), out = path.join(root, 'dist/uix-w5');
const modules = new Map();
function collect(file) {
  const id = path.relative(root, file).split(path.sep).join('/');
  if (modules.has(id)) return id;
  modules.set(id, '');
  const code = file.endsWith('.json') ? `module.exports=${JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8')))};` : fs.readFileSync(file, 'utf8').replace(/require\(['"]([^'"]+)['"]\)/g, (_match, spec) => {
    if (!spec.startsWith('.')) throw Error(`non-relative browser import: ${spec}`);
    const base = path.resolve(path.dirname(file), spec);
    const dependency = [base, `${base}.js`, `${base}.json`].find(p => fs.existsSync(p) && fs.statSync(p).isFile());
    if (!dependency) throw Error(`missing browser import: ${spec}`);
    return `require(${JSON.stringify(collect(dependency))})`;
  });
  modules.set(id, code); return id;
}
const entry = collect(path.join(source, 'runtime.js'));
const bundle = `(function(){'use strict';const modules={\n${[...modules].sort(([a], [b]) => a.localeCompare(b)).map(([id, code]) => `${JSON.stringify(id)}:function(module,exports,require){\n${code}\n}`).join(',\n')}\n};const cache={};function require(id){if(cache[id])return cache[id].exports;const module=cache[id]={exports:{}};modules[id](module,module.exports,require);return module.exports;}globalThis.DamarPresenceRuntime=require(${JSON.stringify(entry)});})();\n`;
fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'runtime.js'), bundle);
for (const name of ['index.html', 'entry.js', 'styles.css']) fs.copyFileSync(path.join(source, name), path.join(out, name));
console.log(JSON.stringify({ status: 'PASS', output: 'dist/uix-w5', sharedModules: modules.size }));

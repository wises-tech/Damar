#!/usr/bin/env node
// Syntax gate for the real local tree, not only the tracked public subset.
"use strict";
const { execFileSync, execFile, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const roots = ["src", "apps", "scripts", "tests", "rust"];
const excludedDirs = new Set(["node_modules", ".git", "target", "dist", "data", "logs", "downloads", "core-snapshot", "inherited-v53", "runtime", "userPlugins", "__pycache__"]);
function walk(dir, out) {
  let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (entry.isDirectory()) { if (!excludedDirs.has(entry.name)) walk(path.join(dir, entry.name), out); }
    else if (entry.isFile()) out.push(path.relative(root, path.join(dir, entry.name)).split(path.sep).join("/"));
  }
}
function collect(exts) {
  const found = []; for (const rel of roots) walk(path.join(root, rel), found);
  let tracked = [];
  try { tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 }).split("\0").filter(Boolean); } catch {}
  return [...new Set([...found, ...tracked])].filter((f) => exts.has(path.extname(f).toLowerCase())).filter((f) => fs.existsSync(path.join(root, f))).sort();
}
const files = collect(new Set([".js", ".cjs", ".mjs"]));
const failed = []; let next = 0;
function worker() {
  if (next >= files.length) return Promise.resolve();
  const file = files[next++];
  return new Promise((done) => execFile(process.execPath, ["--check", file], { cwd: root }, (err, _o, stderr) => { if (err) failed.push(`${file}\n${String(stderr).trim()}`); done(); })).then(worker);
}
Promise.all(Array.from({ length: Math.max(2, os.cpus().length) }, worker)).then(() => {
  const py = checkPython();
  if (failed.length) { console.error(failed.join("\n\n")); console.error(`\ncheck-syntax: ${failed.length} file(s) failed (${files.length} JS, ${py.count} Python checked).`); process.exit(1); }
  console.log(`check-syntax: ${files.length} JS files and ${py.count} Python files OK (real local tree, snapshot excluded).`);
});
const PY_CHECK = ["import sys","bad = 0","for p in sys.stdin.read().split(chr(0)):","    if not p: continue","    try:","        with open(p, 'rb') as f: compile(f.read(), p, 'exec', dont_inherit=True)","    except Exception as e:","        bad += 1; print(p); print(type(e).__name__ + ': ' + str(e)); print()","sys.exit(1 if bad else 0)"].join("\n");
function checkPython() {
  const pyFiles = collect(new Set([".py"])); if (!pyFiles.length) return { count: 0 };
  const candidates = process.platform === "win32" ? [["python", []], ["py", ["-3"]], ["python3", []]] : [["python3", []], ["python", []]];
  for (const [exe, pre] of candidates) {
    const r = spawnSync(exe, [...pre, "-c", PY_CHECK], { cwd: root, input: pyFiles.join("\0"), encoding: "utf8", maxBuffer: 64 << 20 });
    if (r.error || (r.status !== 0 && r.status !== 1)) continue;
    if (r.status === 1) failed.push(`${String(r.stdout).trim()}${r.stderr ? "\n" + String(r.stderr).trim() : ""}`);
    return { count: pyFiles.length };
  }
  failed.push(`Python 3 not found: ${pyFiles.length} Python file(s) could not be checked.`); return { count: 0 };
}
